// Owner 2026-12-30: one way to write a load figure, and which days without work come after the work is done. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { computeLoad } from '../../src/index.ts';
import { isOverAllocated } from '../../src/load.ts';
import { loadPair, loadShares, loadText } from '../../src/rounding.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

describe('the text of a load figure', () => {
  it('is a whole number, half up (the noise of a sum does not count)', () => {
    expect([0, 0.4, 47.5, 47.4999999999999, 47.4, 99.6, 109.4, 110.04, 110.5, 132.4].map((value) => loadText(value))).toEqual(['0%', '0%', '48%', '48%', '47%', '100%', '109%', '110%', '111%', '132%']);
  });
  it('never reads 110% when it is over-allocated', () => {
    expect([110.06, 110.1, 110.4, 110.49].map((value) => loadText(value, true))).toEqual(['110.1%', '110.1%', '110.4%', '110.5%']);
    expect([111, 132.4].map((value) => loadText(value, true))).toEqual(['111%', '132%']);
    for (let value = 110; value < 112; value += 0.01) if (isOverAllocated(value)) expect(Number.parseFloat(loadText(value, true)), String(value)).toBeGreaterThan(110);
    expect(loadText(40, true)).toBe('40%'); // part of an over-allocated month: the flag is not about this figure
  });
  it('writes a change so that both sides differ', () => {
    const pair = (before: number, after: number, overBefore = false, overAfter = false) => { const said = loadPair({ before, after, overBefore, overAfter }); return `${said.before} → ${said.after}`; };
    expect(pair(47, 50)).toBe('47% → 50%');
    expect(pair(18.8, 19.1)).toBe('18.8% → 19.1%');
    expect(pair(110, 110.3, false, true)).toBe('110.0% → 110.3%');
    expect(pair(110.3, 109.8, true)).toBe('110.3% → 109.8%');
    expect(pair(57.2, 110.3, false, true)).toBe('57% → 110.3%');
    expect(pair(110.3, 80, true)).toBe('110.3% → 80%');
    expect(pair(50, 50)).toBe('50% → 50%'); // listed for its colour only (new limits in Settings)
    expect(pair(110.3, 110.3, true, false)).toBe('110.3% → 110.3%'); // someone who becomes a project manager: the figure stays
  });
  it('never writes a change the server lists the same on both sides (owner 2026-12-30)', () => {
    const pair = (before: number, after: number, overBefore = false, overAfter = false) => { const said = loadPair({ before, after, overBefore, overAfter }); return `${said.before} → ${said.after}`; };
    expect(pair(45.06, 45.12)).toBe('45.06% → 45.12%');
    expect(pair(45.12, 45.06)).toBe('45.12% → 45.06%');
    expect(pair(0, 0.06)).toBe('0.0% → 0.1%');
    expect(pair(110, 110.05)).toBe('110.0% → 110.1%');
    expect(pair(110.051, 110.12, true, true)).toBe('110.05% → 110.12%');
    expect(pair(109.96, 110.04)).toBe('109.96% → 110.04%'); // both 110%, and both 110.0%
    expect(pair(110.0499, 110.0501, false, true)).toBe('110.0% → 110.1%'); // listed for the limit
    expect(pair(45.121, 45.123)).toBe('45.121% → 45.123%'); // listed for its colour
    expect(pair(33.3, 33.3 + 1e-12)).toBe('33% → 33%'); // the noise of a sum is no change
    for (let i = 0; i < 4000; i += 1) {
      const before = (i * 7919 % 15000) / 100 + (i % 10) / 1000;
      for (const delta of [0.0501, 0.06, 0.0999]) {
        const said = loadPair({ before, after: before + delta, overBefore: isOverAllocated(before), overAfter: isOverAllocated(before + delta) });
        expect(said.before, `${before} + ${delta}`).not.toBe(said.after);
      }
    }
  });
});

describe('the parts of a load', () => {
  const sum = (texts: readonly string[]) => texts.reduce((total, text) => total + (text.startsWith('under') ? 0 : Number.parseFloat(text)), 0);
  it('add up to the total as it is written', () => {
    expect(loadShares([33.4, 33.4, 33.4], 100.2)).toEqual(['34%', '33%', '33%']);
    expect(loadShares([33.5, 33.5], 67)).toEqual(['34%', '33%']);
    expect(loadShares([60.15, 50.15], 110.3, 1)).toEqual(['60.2%', '50.1%']);
    expect(loadShares([22.561, 22.562], 45.123, 2)).toEqual(['22.56%', '22.56%']);
    for (let seed = 1; seed < 400; seed += 1) {
      const parts = Array.from({ length: 1 + (seed % 7) }, (_, i) => ((seed * 7919 + i * 104729) % 9973) / 131);
      const total = parts.reduce((all, part) => all + part, 0);
      expect(sum(loadShares(parts, total)), String(seed)).toBe(Number.parseFloat(loadText(total)));
      expect(sum(loadShares(parts, total, 1)), String(seed)).toBeCloseTo(Math.floor(total * 10 + 0.5) / 10, 9);
    }
  });
  it('never call a project with work 0%, and are rounded on their own when they are not the whole total', () => {
    expect(loadShares([0.3, 56.7], 57)).toEqual(['under 1%', '57%']);
    expect(loadShares([0, 57], 57)).toEqual(['0%', '57%']);
    expect(loadShares([20.4], 57)).toEqual(['20%']);
    expect(loadShares([], 0)).toEqual([]);
  });
});

describe('the days after the work is done', () => {
  // 5 days of work from Mon 2027-02-01 at 100%: done on Fri 02-05. A milestone holds the End date at Fri 02-26.
  // February has 19 working days, of which 02-08..02-26 are 14 without the holiday of the 15th.
  const plan = (waits: unknown[] = [], capacity: unknown[] = []): PlanCalcSnapshot => ({
    settings: { fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a'], sizeBands: [{ size: 'XL', maxDays: null }] },
    people: [{ id: 'per_a', name: 'Avery', kind: 'team', capacity }], events: [], tasks: [], dependencies: [], waits,
    projects: [{ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: 5, remainingDays: 5 }],
    milestones: [{ id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-02-26', deadlineType: null, status: 'upcoming' }],
    assignments: [{ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: 100, sortOrder: 1 }],
  }) as unknown as PlanCalcSnapshot;
  const pause = (snapshot: PlanCalcSnapshot) => computeLoad(snapshot, '2027-01-15', { fromMonth: '2027-02', toMonth: '2027-02' }).pauses[0];

  it('are counted apart within the days without work', () => {
    expect(pause(plan())).toMatchObject({ pausedDays: 14, doneDays: 14 });
  });
  it('leave out the days of a wait, before and after the end of the work', () => {
    // the wait 02-03..02-04 moves the end of the work to 02-09; 02-10..02-26 are 12 working days
    expect(pause(plan([{ id: 'wat_1', projectId: 'prj_p', startDate: '2027-02-03', days: 2, name: 'W' }]))).toMatchObject({ pausedDays: 14, doneDays: 12 });
    // a wait after the work, 02-22..02-26: 5 of the 14 days are the wait's
    expect(pause(plan([{ id: 'wat_1', projectId: 'prj_p', startDate: '2027-02-22', days: 5, name: 'W' }]))).toMatchObject({ pausedDays: 14, doneDays: 9 });
  });
  it('leave out the days without capacity before the end of the work, and are not named when there is none', () => {
    const away = pause(plan([], [{ from: null, percent: 100 }, { from: '2027-02-03', percent: 0 }, { from: '2027-02-05', percent: 100 }])); // away 02-03 and 02-04
    expect(away).toMatchObject({ pausedDays: 14, doneDays: 12, awayDays: 2 });
    // away after the work is done as well: a day of leave is counted as that alone, so worked, waiting and finished days add up to the days they are available
    const longer = pause(plan([], [{ from: null, percent: 100 }, { from: '2027-02-22', percent: 0 }, { from: '2027-02-27', percent: 100 }]));
    expect(longer).toMatchObject({ pausedDays: 14, doneDays: 9, awayDays: 5 });
    const wholeMonth = { ...plan([{ id: 'wat_1', projectId: 'prj_p', startDate: '2027-02-03', days: 2, name: 'W' }]) };
    (wholeMonth.projects[0] as { remainingDays: number; sizeDays: number }).remainingDays = 17;
    (wholeMonth.projects[0] as { remainingDays: number; sizeDays: number }).sizeDays = 17;
    expect(pause(wholeMonth)).toEqual(expect.not.objectContaining({ doneDays: expect.anything() }));
    expect(pause(wholeMonth)?.pausedDays).toBe(2);
  });
});
