// P5b schedule notes goldens (BR-SCHEDNOTES-1..11). Expected values are typed from Part 4 sections 4.8, 14 and QA-208 (GR-11).
import { describe, expect, it } from 'vitest';
import { scheduleNotes } from '../../../../packages/engine/src/index.ts';
import type { ScheduleNote } from '../../../../packages/engine/src/index.ts';
import { goldenPlan } from '../../../../packages/engine/test/p05/golden.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const of = (notes: ScheduleNote[], code: string): ScheduleNote[] => notes.filter((n) => n.code === code);

describe('P5b schedule notes', () => {
  it('P05-AC-13 [unit] BR-SCHEDNOTES goldens: milestone, finish and over-allocation examples of Part 4 (no deadline notes, OWN-D4; no person_clash notes, OWN-D37), the carried work_done_not_closed note (P5a-SI-1), and the plan fixture emits exactly the 10 notes of QA-208 (8 for planner-a, 10 for planner-b, 8 for the viewer; OWN-D38: no over-allocation note)', async () => {
    // ---- BR-SCHEDNOTES-2, -7 on a small snapshot (today 2026-12-04): weekend, past, outside the dates, in a blocking window
    {
      const { snapshot } = goldenPlan('y21-a', 'a');
      const milestone = (id: string, number: number, date: string) => ({ id, projectId: 'prj_alpha', kind: 'milestone', number, name: `M${number}`, date, deadlineType: null, status: 'upcoming' });
      const withMilestones = (project: Partial<(typeof snapshot.projects)[number]>, ...dates: string[]) => ({
        ...snapshot, projects: [{ ...(snapshot.projects[0] as (typeof snapshot.projects)[number]), ...project }], milestones: dates.map((d, i) => milestone(`mil_${i + 1}`, i + 1, d)),
      });
      const weekend = scheduleNotes(withMilestones({}, '2027-03-06', '2026-11-20'), '2026-12-04');
      expect(of(weekend, 'milestone.on_weekend')).toEqual([{ code: 'milestone.on_weekend', projectId: 'prj_alpha', personId: null, milestoneId: 'mil_1', text: 'Alpha Upgrade milestone 1 (M1): 2027-03-06 is a Saturday', params: { date: '2027-03-06', weekday: 'Saturday' } }]);
      expect(of(weekend, 'milestone.past_not_done')).toEqual([{ code: 'milestone.past_not_done', projectId: 'prj_alpha', personId: null, milestoneId: 'mil_2', text: 'Alpha Upgrade milestone 2 (M2): dated 2026-11-20, which has passed, and not marked done', params: { date: '2026-11-20' } }]);
      // today itself is not past; a Sunday reads Sunday
      expect(of(scheduleNotes(withMilestones({}, '2026-12-04', '2027-03-07'), '2026-12-04'), 'milestone.past_not_done')).toEqual([]);
      expect(of(scheduleNotes(withMilestones({}, '2027-03-07'), '2026-12-04'), 'milestone.on_weekend')[0]?.params).toEqual({ date: '2027-03-07', weekday: 'Sunday' });
      // an event 2027-02-15 -> 2027-03-12 with a milestone dated 2027-03-19; a work project's milestone before its start
      const event = scheduleNotes(withMilestones({ type: 'event', startDate: '2027-02-15', finishDate: '2027-03-12', sizeDays: null }, '2027-03-19'), '2026-12-04');
      expect(of(event, 'milestone.outside_project_dates')).toEqual([{ code: 'milestone.outside_project_dates', projectId: 'prj_alpha', personId: null, milestoneId: 'mil_1', text: "Alpha Upgrade milestone 1 (M1): 2027-03-19 is outside the project's dates (2027-02-15 to 2027-03-12)", params: { date: '2027-03-19', projectStart: '2027-02-15', projectFinish: '2027-03-12' } }]);
      const before = scheduleNotes(withMilestones({}, '2027-01-20'), '2026-12-04');
      expect(of(before, 'milestone.outside_project_dates')[0]?.params).toEqual({ date: '2027-01-20', projectStart: '2027-02-01', projectFinish: '2027-02-25' });
      // a work project's calculated finish is stretched by a late milestone: no "after the finish" note
      expect(of(scheduleNotes(withMilestones({}, '2027-03-19'), '2026-12-04'), 'milestone.outside_project_dates')).toEqual([]);
      // a done milestone is skipped entirely
      const done = withMilestones({}, '2026-11-20');
      expect(scheduleNotes({ ...done, milestones: done.milestones.map((m) => ({ ...m, status: 'done' })) }, '2026-12-04').filter((n) => n.milestoneId !== null)).toEqual([]);
    }

    // ---- BR-SCHEDNOTES-9: the Y21 notes
    {
      const delta = goldenPlan('y21-delta', 'delta');
      expect(scheduleNotes(delta.snapshot, delta.today)).toEqual([{ code: 'finish.no_allocation', projectId: 'prj_delta', personId: null, milestoneId: null, text: 'Delta Rollout: no schedule, no one has an allocation on its working days', params: { missing: 'allocation' } }]);
      const noStart = goldenPlan('y21-delta', 'delta-no-start');
      const missing = scheduleNotes(noStart.snapshot, noStart.today);
      expect(missing.map((n) => n.code)).toEqual(['finish.no_start', 'finish.no_allocation']);
      expect(missing[0]).toMatchObject({ text: 'Delta Rollout: no schedule, no start date', params: { missing: 'start, allocation' } });
      // carried from P5a (P5a-SI-1, P05-AC-10): the tasks variant with every task done at 2027-02-17 raises finish.work_done_not_closed
      const tasks = goldenPlan('y21-tasks', 'tasks');
      expect(of(scheduleNotes(tasks.snapshot, tasks.today), 'finish.work_done_not_closed')).toEqual([]); // work remains at 2027-02-08
      const allDone = goldenPlan('y21-tasks', 'tasks-all-done');
      expect(allDone.today).toBe('2027-02-17');
      expect(of(scheduleNotes(allDone.snapshot, allDone.today), 'finish.work_done_not_closed')).toEqual([{ code: 'finish.work_done_not_closed', projectId: 'prj_alpha', personId: null, milestoneId: null, text: 'Alpha Upgrade: all 12 days of work are done but the project is not closed', params: { sizeDays: '12', effortFinish: '2027-02-12' } }]); // UC-10 (OWN-D63): the recorded finish day, not today
    }

    // ---- OWN-D4: no note for a finish after a deadline nor for a deadline date that has passed (Y21 (d), hard deadline 2027-02-26)
    {
      const d = goldenPlan('y21-d', 'd-deadline-0226');
      const deadlineCodes = (notes: ScheduleNote[]): string[] => notes.filter((n) => n.code.startsWith('deadline.')).map((n) => n.code);
      expect(deadlineCodes(scheduleNotes(d.snapshot, d.today))).toEqual([]);
      expect(deadlineCodes(scheduleNotes(d.snapshot, '2027-03-01'))).toEqual([]); // the date has passed, not met
    }

    // ---- BR-SCHEDNOTES-11: the section 7 fixture gives "Avery is allocated over 110% in Feb 27 (peak 115.4%)" on 2027-01-15
    // (OWN-D38, OWN-D99: February has 19 working days; Gamma 40 + Alpha 50 x 17 6/7 / 19 = 46.992481 (its 18th day is 6/7 used) + the event Beta 60 x 9 / 19 = 28.421053 = 115.413534)
    {
      const { today, snapshot } = goldenPlan('load-7', 'load');
      const over = of(scheduleNotes(snapshot, today), 'person.over_allocated');
      expect(over).toEqual([{ code: 'person.over_allocated', projectId: null, personId: 'per_avery', milestoneId: null, text: 'Avery is allocated over 110% in Feb 27 (peak 115.4%)', params: { months: 'Feb 27', peak: '115.4%' } }]);
      // hidden allocation still counts: the note stays when a project is hidden (BR-GEN-11)
      expect(of(scheduleNotes(snapshot, today, { hiddenProjectIds: ['prj_gamma'] }), 'person.over_allocated')).toHaveLength(1);
    }

    // ---- BR-SCHEDNOTES-6 (milestone.person_clash) is removed by OWN-D37: a milestone has no owner, so no two milestones share one; no snapshot emits the code
    {
      const { today, snapshot } = goldenPlan('load-7', 'load');
      expect(of(scheduleNotes(snapshot, today), 'milestone.person_clash')).toEqual([]);
    }

    // ---- QA-208 on the stored plan fixture (today 2026-12-04): all 10 notes (OWN-D37: 15 less the four person_clash notes; OWN-D38: less the over-allocation
    // note for Blake, whose 110% in December and January is 68.9% and nothing once the load stops where Delta's and Gamma's work ends, Dec 15 and Dec 31), in the order of BR-SCHEDNOTES-1
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const idOf = (key: string): string => plan.keyToId[key] as string;
    const personName = (id: string | null): string | null => (id === null ? null : ((plan.people.find((p) => p.id === id) as (typeof plan.people)[number]).name));
    const numberOf = (id: string | null): number | null => (id === null ? null : ((plan.milestones.find((m) => m.id === id) as (typeof plan.milestones)[number]).number));
    const subject = (n: ScheduleNote): string => `${n.code} ${n.projectId === null ? personName(n.personId) : plan.idToKey[n.projectId]}${n.milestoneId !== null && numberOf(n.milestoneId) !== null ? `#${numberOf(n.milestoneId)}` : ''}`;
    const owner = scheduleNotes(plan, '2026-12-04');
    // OWN-D24: the notes of each project follow the start-date order of the projects (Eta 2026-10-05, Beta and Delta 2026-11-02, Gamma, Epsilon, Sigma, Alpha, Zeta, Kappa with no start date)
    // OWN-D63 (UC-02, UC-03, UC-06): three more: Beta's first milestone is dated before its tasks can finish, Epsilon's start has passed with nothing begun, Alpha's End date falls in a blocking window; OWN-D99: one more, Gamma's second milestone is dated 2026-11-27, the Day After Thanksgiving
    expect(owner.map(subject)).toEqual([
      'milestone.before_task_end beta-migration#1',
      'milestone.on_weekend gamma-hand-over#2',
      'milestone.past_not_done gamma-hand-over#2',
      'milestone.in_event_window epsilon-data-cleanse#1',
      'milestone.on_weekend epsilon-data-cleanse#2',
      'milestone.in_event_window alpha-upgrade#2',
      'project.start_passed_not_started epsilon-data-cleanse',
      'finish.no_size restricted-sigma',
      'finish.no_allocation restricted-sigma',
      'finish.in_event_window alpha-upgrade',
      'finish.no_allocation zeta-portal-refresh',
      'finish.no_start kappa-vendor-review',
      'finish.no_size kappa-vendor-review',
      'finish.no_allocation kappa-vendor-review',
    ]);
    expect(owner).toHaveLength(14);
    expect(of(owner, 'person.over_allocated')).toEqual([]); // OWN-D38
    expect(of(owner, 'milestone.person_clash')).toEqual([]); // OWN-D37
    expect(owner[5]?.params).toEqual({ date: '2027-02-24', eventName: 'Vendor audit window', start: '2027-02-22', finish: '2027-02-26' });
    expect(owner[3]?.params).toMatchObject({ eventName: 'Year-end change freeze' });
    expect(owner[4]?.params).toEqual({ date: '2027-05-08', weekday: 'Saturday' });
    expect(owner[1]).toMatchObject({ text: expect.stringContaining('2026-11-27 is a holiday (Day After Thanksgiving)') as string, params: { date: '2026-11-27', weekday: 'Friday', holiday: 'Day After Thanksgiving' } });
    // no outside_project_dates and no deadline notes on this fixture; no task notes exist
    expect(owner.some((n) => n.code === 'milestone.outside_project_dates' || n.code.startsWith('deadline.'))).toBe(false);
    // other audiences: planner-a (Sigma hidden) 8, planner-b (Delta hidden) 10, the viewer (both) 8 (OWN-D37: were 13, 13, 11 with the clash notes; Delta has no note of its own left; OWN-D38: one less each)
    const delta = idOf('restricted-delta');
    const sigma = idOf('restricted-sigma');
    const plannerA = scheduleNotes(plan, '2026-12-04', { hiddenProjectIds: [sigma] });
    const plannerB = scheduleNotes(plan, '2026-12-04', { hiddenProjectIds: [delta] });
    const viewer = scheduleNotes(plan, '2026-12-04', { hiddenProjectIds: [delta, sigma] });
    expect([plannerA.length, plannerB.length, viewer.length]).toEqual([12, 14, 12]); // OWN-D63: three more each; OWN-D99: the holiday note of Gamma
    // Sigma's two are dropped for planner-a; no note names Delta
    expect(plannerB.some((n) => n.projectId === delta)).toBe(false);
    expect(plannerA.some((n) => n.projectId === sigma)).toBe(false);
    expect(JSON.stringify(viewer)).not.toContain(delta);
    expect(JSON.stringify(viewer)).not.toContain(sigma);
  });
});
