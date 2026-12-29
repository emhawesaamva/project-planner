// P5b plan-health goldens (BR-HEALTH-1..5). Expected values are typed from Part 4 section 18, the label table of section 26.4 and the
// QA-208 table (GR-11); nothing is read from engine output.
import { describe, expect, it } from 'vitest';
import { planHealth } from '../../../../packages/engine/src/index.ts';
import type { HealthCheck, HealthReport } from '../../../../packages/engine/src/index.ts';
import { goldenPlan } from '../../../../packages/engine/test/p05/golden.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const check = (report: HealthReport, id: string): HealthCheck => {
  const found = report.checks.find((c) => c.id === id);
  if (!found) throw new Error(`no check ${id}`);
  return found;
};
const codes = (c: HealthCheck): string[] => c.findings.map((f) => f.code);

describe('P5b plan health', () => {
  it('P05-AC-14 [unit] BR-HEALTH: 5 checks (OWN-D37: owners and near_dates are gone; OWN-D51: horizon, stale and external_ref are gone), codes and labels, schedulable, no deadline check (OWN-D4), and the plan fixture table check by check for every audience', async () => {
    // ---- the five checks, their order and exact labels (section 26.4; OWN-D37 removed owners and near_dates; OWN-D51 removed horizon, stale and external_ref)
    {
      const { today, snapshot } = goldenPlan('y21-a', 'a');
      const report = planHealth(snapshot, today);
      expect(report.checks.map((c) => [c.id, c.label])).toEqual([
        ['schedulable', 'Projects schedulable'],
        ['past_dates', 'No past dates'], ['done', 'Done items recorded'], ['dependencies', 'Dependencies trackable'], ['load', 'Allocation within 110%'],
      ]);
      expect(report.today).toBe('2027-01-15');
      expect(report.window).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    }

    // ---- 2 schedulable: one finding per missing item and per unsized task
    {
      const delta = goldenPlan('y21-delta', 'delta-no-start');
      const sched = check(planHealth(delta.snapshot, delta.today), 'schedulable');
      expect(sched.status).toBe('fail');
      expect(codes(sched)).toEqual(['finish.no_start', 'finish.no_allocation']);
      expect(sched.findings[0]?.message).toBe('Delta Rollout has no schedule: start');
      const tasks = goldenPlan('y21-tasks', 'tasks');
      const unsized = check(planHealth(tasks.snapshot, tasks.today), 'schedulable');
      expect(unsized.findings.map((f) => [f.code, f.entity, f.severity])).toEqual([['task.unsized', 'tasks', 'warning']]);
      expect(unsized.findings[0]?.message).toBe('Alpha Upgrade: task Docs has no days');
    }

    // ---- OWN-D4: finishing after a deadline is not a finding, whatever its type; a passed deadline is not either
    {
      const d = goldenPlan('y21-d', 'd-deadline-0226'); // today 2027-02-17, hard deadline 2027-02-26, finish 2027-03-03
      const report = planHealth(d.snapshot, d.today);
      expect((report.checks.map((c) => c.id) as string[]).includes('deadlines')).toBe(false);
      expect(report.checks.flatMap((c) => c.findings).some((f) => f.code.startsWith('deadline.'))).toBe(false);
      const later = planHealth(d.snapshot, '2027-03-01'); // the deadline date has passed and it is not met
      expect(later.checks.flatMap((c) => c.findings).some((f) => f.code.startsWith('deadline.'))).toBe(false);
    }

    // ---- 9 horizon and 11 stale are removed (OWN-D51): an unfilled month and an unconfirmed remaining figure are no findings

    // ---- 8 load: the section 7 fixture, today 2027-01-15, gives person.over_allocated for Avery (Feb 27, peak 115.4%).
    // OWN-D38: the peak was 115.0 (Gamma 40 + Alpha 45 + Beta 30); Alpha's 18th day is only 6/7 used, so Alpha is 50 x 17 6/7 / 19 = 46.992481 (OWN-D99: February has 19 working days): 40 + 46.992481 + 28.421053 = 115.413534
    {
      const { today, snapshot } = goldenPlan('load-7', 'load');
      const load = check(planHealth(snapshot, today), 'load');
      expect(load.status).toBe('fail');
      expect(load.findings).toHaveLength(1);
      expect(load.findings[0]).toMatchObject({ code: 'person.over_allocated', projectId: null, entityId: 'per_avery', message: 'Avery is allocated over 110% in Feb 27 (peak 115.4%)', params: { months: 'Feb 27', peak: '115.4%' } });
      // a person-level finding names no project, so a project filter keeps it (BR-HEALTH-4)
      expect(check(planHealth(snapshot, today, { view: { projectIds: ['prj_alpha'] } }), 'load').status).toBe('fail');
    }

    // ---- the stored plan fixture, today 2026-12-04: every check's status and finding list (QA-208), the owner first
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const idOf = (key: string): string => plan.keyToId[key] as string;
    const subject = (f: HealthReport['checks'][number]['findings'][number]): string => {
      const project = f.projectId === null ? '' : (plan.idToKey[f.projectId] as string);
      const detail = f.code === 'task.unsized' ? ` ${String(f.message.split('task ')[1]?.replace(' has no days', ''))}`
        : f.code.startsWith('dependency.') ? ` ${String(f.params['dependency'])}`
            : f.code === 'person.over_allocated' ? ` ${String(f.params['months'])}`
              : f.code === 'plan.horizon_empty' ? ` ${String(f.params['months'])}`
                : '';
      const milestone = f.entity === 'milestones' ? `#${(plan.milestones.find((m) => m.id === f.entityId) as (typeof plan.milestones)[number]).number}` : '';
      return `${f.code} ${project}${milestone}${detail}`.replace(/\s+/g, ' ').trim();
    };
    const listOf = (report: HealthReport, id: string): string[] => check(report, id).findings.map(subject);
    const owner = planHealth(plan, '2026-12-04');
    expect(owner.window).toEqual({ from: '2026-12-01', to: '2027-11-30' });
    expect(owner.checks.map((c) => [c.id, c.status, c.findings.length])).toEqual([
      ['schedulable', 'fail', 8], ['past_dates', 'fail', 2], ['done', 'pass', 0], // OWN-D37: no owners (was fail, 4) and no near_dates (was fail, 3)
      // OWN-D38: load passes (was fail, 1): Blake's 110% in December and January is now 68.9% and nothing, because Delta's 5 remaining days are done on Dec 15 and Gamma's 10 on Dec 30, and the milestones that hold both End dates at Jan 29 carry no load
      // OWN-D51: dependencies lose the two no_owner findings (5 to 3); horizon (1), stale (1) and external_ref (7, info) are gone
      ['dependencies', 'fail', 3], ['load', 'pass', 0],
    ]);
    expect(owner.checks.filter((c) => c.status === 'pass')).toHaveLength(2);
    expect(owner.checks.filter((c) => c.status === 'fail')).toHaveLength(3);
    expect(owner.counts).toEqual({ warning: 13, info: 0 }); // OWN-D37: 24 less the 4 owner and the 3 near-date findings; OWN-D38: less the over-allocation finding; OWN-D51: 16 less horizon 1, stale 1 and no_owner 2; the 7 info findings were external_ref
    expect(owner.ok).toBe(false);
    const sorted = (list: string[]): string[] => [...list].sort();
    expect(sorted(listOf(owner, 'schedulable'))).toEqual(sorted([
      'finish.no_allocation zeta-portal-refresh', 'finish.no_start kappa-vendor-review', 'finish.no_size kappa-vendor-review', 'finish.no_allocation kappa-vendor-review',
      'finish.no_size restricted-sigma', 'finish.no_allocation restricted-sigma', 'task.unsized beta-migration Vendor sign-off',
      'milestone.before_task_end beta-migration#1', // OWN-D63 (UC-03)
    ]));
    expect(sorted(listOf(owner, 'past_dates'))).toEqual(sorted(['milestone.past_not_done gamma-hand-over#2', 'dependency.overdue beta-migration Vendor licence key']));
    expect(sorted(listOf(owner, 'dependencies'))).toEqual(sorted([
      'dependency.no_date gamma-hand-over Backfill for Devon', 'dependency.no_date eta-reporting Delta', 'dependency.no_date eta-reporting Reporting platform choice',
    ]));
    expect(listOf(owner, 'load')).toEqual([]); // OWN-D38: was 'person.over_allocated Dec 26, Jan 27' (peak 110.0%)
    expect(owner.checks.map((c) => c.id)).not.toContain('ranks'); // OWN-D24: no rank check
    for (const gone of ['horizon', 'stale', 'external_ref']) expect(owner.checks.map((c) => c.id)).not.toContain(gone); // OWN-D51
    // a finding with a project is in start-date project order within its check (BR-HEALTH-1, OWN-D24)
    const order = plan.projects.length === 0 ? [] : ['eta-reporting', 'beta-migration', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'alpha-upgrade', 'zeta-portal-refresh', 'kappa-vendor-review']; // OWN-D24: start-date order
    const positions = check(owner, 'schedulable').findings.map((f) => order.indexOf(plan.idToKey[f.projectId as string] as string));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    // the other audiences (BR-HEALTH-4): the same derivation with the hidden projects dropped; load and horizon still count hidden work
    const sizes = (report: HealthReport): Record<string, number> => Object.fromEntries(report.checks.map((c) => [c.id, c.findings.length]));
    const plannerA = planHealth(plan, '2026-12-04', { view: { hiddenProjectIds: [idOf('restricted-sigma')] } });
    expect(plannerA.counts).toEqual({ warning: 11, info: 0 }); // OWN-D63: + milestone.before_task_end; // OWN-D37: 21 less 3 owner and 3 near-date findings; OWN-D38: less the over-allocation finding; OWN-D51: 14 less stale 1, horizon 1, no_owner 2; the 6 info were external_ref
    expect(sizes(plannerA)).toMatchObject({ schedulable: 6, load: 0, dependencies: 3 });
    const plannerB = planHealth(plan, '2026-12-04', { view: { hiddenProjectIds: [idOf('restricted-delta')] } });
    expect(plannerB.counts).toEqual({ warning: 13, info: 0 }); // OWN-D63: + milestone.before_task_end; // OWN-D37: 25 less 4 owner and 3 near-date findings; OWN-D38: less the over-allocation finding; OWN-D51: 17 less stale 1, horizon 1, no_owner 3 (gamma, beta, Eta's "Restricted project" line)
    expect(sizes(plannerB)).toMatchObject({ dependencies: 3, load: 0 });
    expect(sorted(listOf(plannerB, 'dependencies'))).toContain('dependency.no_date eta-reporting Restricted project'); // Eta's line reads "Restricted project"; it has no date
    const viewer = planHealth(plan, '2026-12-04', { view: { hiddenProjectIds: [idOf('restricted-delta'), idOf('restricted-sigma')] } });
    expect(viewer.counts).toEqual({ warning: 11, info: 0 }); // OWN-D63: + milestone.before_task_end; // OWN-D37: 22 less 3 owner and 3 near-date findings; OWN-D38: less the over-allocation finding; OWN-D51: 15 less stale 1, horizon 1, no_owner 3; the 5 info were external_ref
    expect(sizes(viewer)).toMatchObject({ schedulable: 6, dependencies: 3 });
    expect(JSON.stringify(viewer)).not.toContain(idOf('restricted-delta'));
    expect(JSON.stringify(viewer)).not.toContain(idOf('restricted-sigma'));
    // a check whose findings are all dropped reads pass; status, counts and ok are recomputed from what is kept
    const onlyAlpha = planHealth(plan, '2026-12-04', { view: { projectIds: [idOf('alpha-upgrade')] } });
    expect(check(onlyAlpha, 'past_dates').status).toBe('pass');
    expect(check(onlyAlpha, 'load').status).toBe('pass'); // OWN-D38: nobody is over-allocated on this fixture; the section 7 leg above shows a person-level finding surviving a project filter
    expect(onlyAlpha.counts.warning).toBe(onlyAlpha.checks.flatMap((c) => c.findings).filter((f) => f.severity === 'warning').length);
    // 2 pass and 3 fail on the owner's view; the score of the UI is 2 of 5 (OWN-D37: was 1 of 9; OWN-D38: load passes; OWN-D51: 2 of 7 before)
    const scored = owner.checks.filter((c) => c.status !== 'info');
    expect([scored.filter((c) => c.status === 'pass').length, scored.length]).toEqual([2, 5]);
  });
});
