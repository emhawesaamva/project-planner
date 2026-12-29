// P5b dependency tracker goldens (BR-DEPTRACK-1..7). Expected values are typed from Part 4 section 13 and QA-208 (GR-11).
import { describe, expect, it } from 'vitest';
import { dependencyTracker } from '../../../../packages/engine/src/index.ts';
import type { TrackerGroup } from '../../../../packages/engine/src/index.ts';
import { goldenPlan } from '../../../../packages/engine/test/p05/golden.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const summary = (g: TrackerGroup) => ({ name: g.name, state: g.state, need: g.need, owners: g.owners, ownerFrom: g.ownerFrom, rows: g.rows.length });
const group = (groups: TrackerGroup[], name: string): TrackerGroup => {
  const found = groups.find((g) => g.name === name);
  if (!found) throw new Error(`no group ${name}`);
  return found;
};

describe('P5b dependency tracker', () => {
  it('P05-AC-12 [unit] BR-DEPTRACK goldens: the section 13 scenario (groups, owners, notes, close, landsLate, counts), shared lines, needed-by derivation, states and boundaries, hidden targets, and the QA-208 plan anchors', async () => {
    const { today, snapshot } = goldenPlan('tracker-13', 'tracker');
    const result = dependencyTracker(snapshot, today);
    expect(result.soonUntil).toBe('2027-01-03');
    // Part 4 section 13 (OWN-D24: no rank tie-break and first appearance in start-date order, so the group with the two spellings reads in the spelling of the project that starts first and the undated groups follow first appearance): the eight groups in order (state / need / group / owners / notes)
    expect(result.groups.map(summary)).toEqual([
      { name: 'Vendor sandbox', state: 'overdue', need: '2026-11-30', owners: ['Vendor X contact'], ownerFrom: '', rows: 1 },
      { name: 'Change freeze', state: 'soon', need: '2026-12-21', owners: [], ownerFrom: '', rows: 1 },
      { name: 'Alpha Upgrade milestone 1', state: 'later', need: '2027-01-10', owners: ['Avery, Blake, Casey'], ownerFrom: 'team on that project', rows: 2 }, // OWN-D37: a milestone has no owner, so the fallback is Alpha's team (was Avery, 'owner of that milestone')
      { name: 'approve network change', state: 'later', need: '2027-01-15', owners: ['Casey'], ownerFrom: '', rows: 2 },
      { name: 'Licence key', state: 'later', need: '2027-03-01', owners: ['Devon'], ownerFrom: '', rows: 1 },
      { name: 'Backfill hire', state: 'done', need: null, owners: ['Devon'], ownerFrom: '', rows: 1 },
      { name: 'Omega Project', state: 'nodate', need: null, owners: [], ownerFrom: '', rows: 1 },
      { name: 'Beta Migration', state: 'nodate', need: null, owners: ['Avery, Devon'], ownerFrom: 'team on that project', rows: 1 },
    ]);
    // counts: d8 (resolved) and d9 (superseded) are excluded from rows; the open groups with no owner are #2 and #6
    expect(result.counts).toEqual({ rows: 10, open: 7, overdue: 1, soon: 1, later: 3, nodate: 2, done: 1, noOwner: 2 });
    // the shared line: d6 (Beta, closed by its own done milestone) and d3 (Gamma); `first` = d3 because d6 is closed
    const shared = group(result.groups, 'Alpha Upgrade milestone 1');
    expect(shared.rows.map((r) => r.dependencyId)).toEqual(['dep_d6', 'dep_d3']);
    expect(shared.firstDependencyId).toBe('dep_d3');
    expect(shared.rows[0]).toMatchObject({ close: 'Beta Migration milestone 1 is done', landsLate: false, need: '2026-12-20', needFrom: 'page' });
    expect(shared.rows[0]?.notes).toEqual(['Beta Migration: needed-by date is after milestone 1 (2026-11-20)', 'Lands late for Beta Migration: Alpha Upgrade milestone 1 is due 2027-01-29']);
    expect(shared.rows[1]).toMatchObject({ close: '', landsLate: true, need: '2027-01-10', needFrom: 'page' });
    expect(shared.rows[1]?.notes).toEqual(['Gamma Hand-over: needed by 2027-01-10, before milestone 1 (2027-04-30)', 'Lands late for Gamma Hand-over: Alpha Upgrade milestone 1 is due 2027-01-29']); // OWN-D67
    // landsLate is true on row d3 only
    expect(result.groups.flatMap((g) => g.rows).filter((r) => r.landsLate).map((r) => r.dependencyId)).toEqual(['dep_d3']);
    // needed-by derivation: a window gives needFrom 'window'; no needBy gives the milestone's date (d2 would be 2027-02-26)
    expect(group(result.groups, 'Change freeze').rows[0]).toMatchObject({ need: '2026-12-21', needFrom: 'window' });
    const approve = group(result.groups, 'approve network change');
    expect(approve.firstDependencyId).toBe('dep_d1');
    expect(approve.rows.map((r) => [r.dependencyId, r.need, r.needFrom])).toEqual([['dep_d2', '2027-02-26', 'milestone'], ['dep_d1', '2027-01-15', 'page']]); // OWN-D24: the rows of a shared line follow the start-date order of their projects
    // the conflict row carries the needed-by note against its own milestone and "Conflict to resolve"
    expect(group(result.groups, 'Licence key').rows[0]?.notes).toEqual(['Beta Migration: needed-by date is after milestone 2 (2027-02-26)', 'Conflict to resolve']);
    expect(group(result.groups, 'Omega Project').rows[0]?.notes).toEqual(['Names a project the plan does not have']);
    expect(group(result.groups, 'Backfill hire').rows[0]).toMatchObject({ close: 'Beta Migration milestone 1 is done', need: '2026-11-20' }); // notes and close accumulate independently
    expect(group(result.groups, 'Beta Migration').firstDependencyId).toBeNull();

    // states at their boundaries: today itself is not overdue, soonUntil itself is soon (BR-DEPTRACK-3)
    expect(group(dependencyTracker(snapshot, '2027-01-15').groups, 'approve network change').state).toBe('soon'); // need == today
    expect(group(dependencyTracker(snapshot, '2027-01-16').groups, 'approve network change').state).toBe('overdue');
    expect(group(dependencyTracker(snapshot, '2026-12-16').groups, 'approve network change').state).toBe('soon'); // need == soonUntil 2027-01-15
    expect(group(dependencyTracker(snapshot, '2026-12-15').groups, 'approve network change').state).toBe('later'); // soonUntil 2027-01-14 < need
    // a target that is complete closes the row; a deferred or cancelled target is named as such (UC-19); a soft-deleted or unknown target is "Names a project the plan does not have"
    const mutate = (change: (s: typeof snapshot) => typeof snapshot) => dependencyTracker(change(structuredClone(snapshot)), today);
    const betaGone = (lifecycle: string, deletedAt: string | null) => mutate((s) => ({ ...s, projects: s.projects.map((p) => (p.id === 'prj_beta' ? { ...p, lifecycle, rank: lifecycle === 'active' ? 2 : null, deletedAt } : p)) }));
    const d4 = (r: ReturnType<typeof dependencyTracker>) => r.groups.flatMap((g) => g.rows).find((x) => x.dependencyId === 'dep_d4');
    expect(d4(betaGone('complete', null))).toMatchObject({ close: 'Beta Migration is complete', notes: [] });
    expect(d4(betaGone('deferred', null))).toMatchObject({ close: '', notes: ['Beta Migration is deferred'] }); // UC-19 (OWN-D63): the row says what happened to the project
    expect(d4(betaGone('active', '2026-12-01T00:00:00.000Z'))).toMatchObject({ close: '', notes: ['Names a project the plan does not have'] });
    // an unscheduled target has no deliverable date: "has no date"
    const noDate = mutate((s) => ({ ...s, projects: s.projects.map((p) => (p.id === 'prj_beta' ? { ...p, startDate: null } : p)) }));
    expect(d4(noDate)?.notes).toEqual(['Beta Migration has no date']);

    // BR-DEPTRACK-7: a hidden target keeps the row as "Restricted project": no close, no date note, no owner fallback, no trace in the key
    const hidden = dependencyTracker(snapshot, today, { hiddenProjectIds: ['prj_alpha'] });
    const restricted = hidden.groups.find((g) => g.name === 'Restricted project');
    expect(restricted?.rows.map((r) => r.dependencyId)).toEqual(['dep_d6', 'dep_d3']); // both rows name the hidden target; d6 is still closed by its own done milestone
    expect(restricted?.rows[0]).toMatchObject({ close: 'Beta Migration milestone 1 is done', landsLate: false });
    const sharedHidden = hidden.groups.flatMap((g) => g.rows);
    expect(sharedHidden.find((r) => r.dependencyId === 'dep_d3')).toMatchObject({ close: '', owner: '', ownerFrom: '', landsLate: false });
    expect(sharedHidden.find((r) => r.dependencyId === 'dep_d3')?.notes).toEqual(['Gamma Hand-over: needed by 2027-01-10, before milestone 1 (2027-04-30)']); // OWN-D67: the row's own project and milestone; nothing of the hidden target
    expect(JSON.stringify(hidden)).not.toContain('Alpha Upgrade');
    expect(JSON.stringify(hidden)).not.toContain('prj_alpha');
    // rows of projects not kept are dropped before grouping; a user filter keeps notes computed on the full data
    const only = dependencyTracker(snapshot, today, { projectIds: ['prj_gamma'] });
    expect(only.groups.map((g) => g.name)).toEqual(['Alpha Upgrade milestone 1', 'Beta Migration']);
    expect(only.counts).toEqual({ rows: 2, open: 2, overdue: 0, soon: 0, later: 1, nodate: 1, done: 0, noOwner: 0 });
    expect(only.groups[0]?.rows[0]?.notes).toEqual(['Gamma Hand-over: needed by 2027-01-10, before milestone 1 (2027-04-30)', 'Lands late for Gamma Hand-over: Alpha Upgrade milestone 1 is due 2027-01-29']); // OWN-D67

    // ---- QA-208 on the stored plan fixture (today 2026-12-04)
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const idOf = (key: string): string => plan.keyToId[key] as string;
    const tracker = dependencyTracker(plan, '2026-12-04');
    expect(tracker.counts).toEqual({ rows: 12, open: 9, overdue: 1, soon: 3, later: 2, nodate: 3, done: 0, noOwner: 2 });
    expect(tracker.groups.map(summary)).toEqual([
      { name: 'Vendor licence key', state: 'overdue', need: '2026-12-01', owners: ['Quinn'], ownerFrom: '', rows: 2 },
      { name: 'Trainer availability', state: 'soon', need: '2026-12-11', owners: ['Riley'], ownerFrom: '', rows: 1 },
      { name: 'Choose hosting option', state: 'soon', need: '2026-12-18', owners: ['Riley'], ownerFrom: '', rows: 1 },
      { name: 'Year-end change freeze', state: 'soon', need: '2026-12-21', owners: [], ownerFrom: '', rows: 2 },
      { name: 'Gamma Hand-over milestone 3', state: 'later', need: '2027-02-01', owners: ['Casey, Blake'], ownerFrom: 'team on that project', rows: 1 }, // OWN-D37: Gamma's team (was Casey, 'owner of that milestone')
      { name: 'Alpha Upgrade milestone 1', state: 'later', need: '2027-02-15', owners: ['Avery, Blake, Devon'], ownerFrom: 'team on that project', rows: 2 }, // OWN-D37: Alpha's team (was Avery, 'owner of that milestone')
      { name: 'Delta', state: 'nodate', need: null, owners: ['Blake, Casey'], ownerFrom: 'team on that project', rows: 1 },
      { name: 'Reporting platform choice', state: 'nodate', need: null, owners: ['Riley'], ownerFrom: '', rows: 1 },
      { name: 'Backfill for Devon', state: 'nodate', need: null, owners: [], ownerFrom: '', rows: 1 }, // OWN-D24: the undated groups follow first appearance in start-date order (Gamma starts after Delta and Eta, so its group is last)
    ]);
    // the Alpha-milestone-1 line: Beta's row carries "Lands late" (need 2027-02-15 < milestone 2027-02-17)
    const alphaLine = group(tracker.groups, 'Alpha Upgrade milestone 1');
    const betaRow = alphaLine.rows.find((r) => r.projectId === idOf('beta-migration'));
    expect(betaRow?.landsLate).toBe(true);
    expect(betaRow?.notes).toContain('Lands late for Beta Migration: Alpha Upgrade milestone 1 is due 2027-02-17');
    expect(alphaLine.rows.filter((r) => r.landsLate)).toHaveLength(1); // Zeta's need (2027-04-01) is after the milestone
    // the Vendor line is overdue and takes its need from Beta's row (2026-12-01 before Alpha's 2027-01-15)
    expect(group(tracker.groups, 'Vendor licence key').firstDependencyId).toBe(group(tracker.groups, 'Vendor licence key').rows.find((r) => r.projectId === idOf('beta-migration'))?.dependencyId);
    // other audiences (BR-DEPTRACK-7): planner-a (Sigma hidden) noOwner 2, planner-b (Delta hidden) 3, viewer (both) 3
    const hiddenOf = (...keys: string[]) => ({ hiddenProjectIds: keys.map(idOf) });
    expect(dependencyTracker(plan, '2026-12-04', hiddenOf('restricted-sigma')).counts.noOwner).toBe(2);
    const plannerB = dependencyTracker(plan, '2026-12-04', hiddenOf('restricted-delta'));
    expect(plannerB.counts.noOwner).toBe(3);
    expect(plannerB.groups.find((g) => g.name === 'Restricted project')).toMatchObject({ state: 'nodate', owners: [] });
    expect(dependencyTracker(plan, '2026-12-04', hiddenOf('restricted-delta', 'restricted-sigma')).counts.noOwner).toBe(3);
  });
});
