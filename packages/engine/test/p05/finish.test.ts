import { describe, expect, it } from 'vitest';
import { calcSpan, computeSchedules, effectivePeriod, finishChanges } from '../../src/index.ts';
import type { ProjectSchedule } from '../../src/calc-types.ts';
import { goldenCases } from './golden.ts';

const scheduleOf = (id: string, name: string, projectId = 'prj_alpha'): ProjectSchedule => {
  const entry = goldenCases(id)[name];
  if (!entry) throw new Error(`no golden case ${id}/${name}`);
  const schedule = computeSchedules(entry.snapshot, entry.today)[projectId];
  if (!schedule) throw new Error(`no schedule for ${projectId} in ${id}/${name}`);
  return schedule;
};

describe('the Y21 goldens (BR-FINISH, Part 4 section 4.8)', () => {
  it('P05-AC-10 [unit] y21-a..d, the tasks variant and the unscheduled Delta Rollout, each at its own today and equal to 1e-9 before rounding', () => {
    // (a) today Fri 2027-01-15: size 10 entered, band S, anchor Mon 2027-02-01, rate 0.5 x 0.8 + 0.2 x 0.8 = 0.56, 18th working day (Mon 2027-02-15 is a holiday, OWN-D99)
    const a = scheduleOf('y21-a', 'a');
    expect(a).toMatchObject({ sizeSource: 'entered', sizeDays: 10, remainingDays: 10, doneDays: 0, sizeBand: 'S', anchor: '2027-02-01', effortFinish: '2027-02-25', finish: '2027-02-25', start: '2027-02-01', driver: 'effort', durationWorkingDays: 18, state: 'scheduled', finishSource: 'calculated', missing: [], lastMilestoneDate: null, lastMilestoneId: null, governingDeadline: null });
    expect(a.ratePerDay).toBeCloseTo(0.56, 9);

    // (b) a milestone dated Mon 2027-03-15 holds the finish
    const b = scheduleOf('y21-b', 'b');
    expect(b).toMatchObject({ effortFinish: '2027-02-25', lastMilestoneDate: '2027-03-15', finish: '2027-03-15', driver: 'milestone', durationWorkingDays: 30 });

    // (c) plus a hard deadline on 2027-03-31: it is carried as the governing deadline; there is no late flag or margin (OWN-D4)
    const c = scheduleOf('y21-c', 'c');
    expect(c).toMatchObject({ finish: '2027-03-15', governingDeadline: { milestoneId: 'mil_2', date: '2027-03-31', type: 'hard' } });
    expect(scheduleOf('y21-c', 'c-without-milestone')).toMatchObject({ finish: '2027-02-25' });
    expect(c).not.toHaveProperty('late');
    expect(c).not.toHaveProperty('marginWorkingDays');

    // (d) the slip, today Wed 2027-02-17, remaining 6: anchor 02-17, 10 days 5.60 < 6, 11 days 6.16 -> Wed 2027-03-03; start stays 02-01
    const d = scheduleOf('y21-d', 'd');
    expect(d).toMatchObject({ remainingDays: 6, doneDays: 4, anchor: '2027-02-17', start: '2027-02-01', effortFinish: '2027-03-03', finish: '2027-03-03', driver: 'effort', durationWorkingDays: 22 });
    expect(d.ratePerDay).toBeCloseTo(0.56, 9);
    expect(scheduleOf('y21-d', 'd-deadline-0331')).toMatchObject({ finish: '2027-03-03' });
    // a finish after the governing deadline changes nothing about the schedule (OWN-D4)
    expect(scheduleOf('y21-d', 'd-deadline-0226')).toMatchObject({ finish: '2027-03-03', governingDeadline: { date: '2027-02-26', type: 'hard' } });

    // tasks variant, today Mon 2027-02-08: size 4 + 5 + 3 + 0 = 12 (band S), remaining 8, finish Mon 2027-03-01
    const tasks = scheduleOf('y21-tasks', 'tasks');
    expect(tasks).toMatchObject({ sizeSource: 'tasks', sizeDays: 12, sizeBand: 'S', remainingDays: 8, doneDays: 4, anchor: '2027-02-08', effortFinish: '2027-03-01', finish: '2027-03-01', state: 'scheduled' });
    // every task done by 2027-02-12 and today 2027-02-17: remaining 0 with size 12, finish = max(start, latest actualFinish): UC-10 (OWN-D63), it no longer slides with today.
    // The note `finish.work_done_not_closed` that goes with this state is a scheduleNotes output (BR-SCHEDNOTES-9, P5b): see P5a-SI-1.
    const done = scheduleOf('y21-tasks', 'tasks-all-done');
    expect(done).toMatchObject({ remainingDays: 0, sizeDays: 12, doneDays: 12, effortFinish: '2027-02-12', finish: '2027-02-12', state: 'scheduled', missing: [], driver: 'effort' });

    // the unscheduled Delta Rollout: rate 0 on all 1,305 days -> missing ['allocation'], drawn 2027-03-01 -> 2027-03-19
    const delta = scheduleOf('y21-delta', 'delta', 'prj_delta');
    expect(delta).toMatchObject({ state: 'unscheduled', missing: ['allocation'], start: '2027-03-01', finish: '2027-03-19', effortFinish: null, driver: null, anchor: '2027-03-01', durationWorkingDays: null, lastMilestoneDate: '2027-03-19' });
    expect(delta.ratePerDay).toBeCloseTo(0, 9);
    // with no start as well: missing ['start', 'allocation'], drawn start is today
    expect(scheduleOf('y21-delta', 'delta-no-start', 'prj_delta')).toMatchObject({ state: 'unscheduled', missing: ['start', 'allocation'], start: '2027-01-15' });
  });

  it('GT-FINISH-1 the walk is the first working day the running sum reaches the remaining work, and a finish chain: finishChanges lists only finish differences', () => {
    const a = goldenCases('y21-a')['a'];
    const b = goldenCases('y21-b')['b'];
    if (!a || !b) throw new Error('missing golden');
    const before = computeSchedules(a.snapshot, a.today);
    const after = computeSchedules(b.snapshot, b.today);
    expect(finishChanges(before, after)).toEqual([{ projectId: 'prj_alpha', before: '2027-02-25', after: '2027-03-15' }]);
    expect(finishChanges(before, before)).toEqual([]);
    expect(finishChanges({}, before)).toEqual([{ projectId: 'prj_alpha', before: null, after: '2027-02-25' }]);
    expect(finishChanges(before, {})).toEqual([{ projectId: 'prj_alpha', before: '2027-02-25', after: null }]);
  });

  it('P05-AC-02 [unit] BR-PERIOD goldens: everyone on a project follows the project, unscheduled counts on its start, beyond-horizon runs open; Alpha span and load period', () => {
    const entry = goldenCases('y21-a')['a'];
    if (!entry) throw new Error('missing golden');
    const project = entry.snapshot.projects[0];
    const schedule = computeSchedules(entry.snapshot, entry.today)['prj_alpha'];
    if (!project || !schedule) throw new Error('missing project');
    // the span never reads the calculated finish; the load period is clipped to the schedule (BR-PERIOD-2, -3; OWN-D128: an assignment has no dates of its own)
    expect(calcSpan(project)).toEqual({ from: '2027-02-01', to: null });
    expect(effectivePeriod(project, schedule)).toEqual({ from: '2027-02-01', to: '2027-02-25' });
    // an event follows the entered dates (Beta, 2027-02-15 to 2027-03-12)
    const event = { type: 'event', startDate: '2027-02-15', finishDate: '2027-03-12' };
    const eventSchedule = { start: '2027-02-15', finish: '2027-03-12', state: 'scheduled' } as const;
    expect(calcSpan(event)).toEqual({ from: '2027-02-15', to: '2027-03-12' });
    expect(effectivePeriod(event, eventSchedule)).toEqual({ from: '2027-02-15', to: '2027-03-12' });
    // an unscheduled project with no start (today 2027-01-15): UC-14 (OWN-D63): from the drawn start with no end (Y12 took one day only); OWN-D97: assigned, with no load
    const noStart = scheduleOf('y21-delta', 'delta-no-start', 'prj_delta');
    expect(effectivePeriod({ type: 'work', startDate: null, finishDate: null }, noStart)).toEqual({ from: '2027-01-15', to: null });
    // and the unscheduled Delta with a start: no end either (UC-14)
    const delta = scheduleOf('y21-delta', 'delta', 'prj_delta');
    expect(effectivePeriod({ type: 'work', startDate: '2027-03-01', finishDate: null }, delta)).toEqual({ from: '2027-03-01', to: null });
    // beyond the horizon the period is unbounded above
    expect(effectivePeriod(project, { start: '2027-02-01', finish: null, state: 'beyond-horizon' })).toEqual({ from: '2027-02-01', to: null });
  });
});
