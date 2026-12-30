// R3-DRAG (OWN-D143): the pure part of moving a project bar. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { isShortcut } from '../../components/shortcuts.ts';
import { ApiError } from '../../api/errors.ts';
import { canMove, moveFailure, moveLines, moveOperations, moveSaid, movedGeometry, movedText, refusedText, snapStart, stepStart } from './barMove.ts';
import type { BarMove, MovePreview } from './barMove.ts';
import type { ChartRange, RoadmapProject } from './gantt.ts';
import { heldMark } from './returnMark.ts';

const project = (over: Partial<RoadmapProject> = {}, schedule: Partial<RoadmapProject['schedule']> = {}): RoadmapProject => ({
  id: 'p1', projectId: 'p1', key: 'alpha', title: 'Alpha', displayName: 'Alpha', version: 4, type: 'work', lifecycle: 'active',
  geometry: { outsideWindow: false, startsBeforeWindow: false, endsAfterWindow: false, missing: [] }, ...over,
  schedule: { state: 'scheduled', start: '2027-02-01', finish: '2027-02-25', missing: [], finishSource: 'calculated', ...schedule },
}) as unknown as RoadmapProject;
const range: ChartRange = { startDate: '2027-01-01', endDate: '2027-12-31', days: 365 };

describe('where a bar can be put', () => {
  it('OWN-D143-AC-01 [unit] a drag lands on a working day: a weekend and a holiday go on in the direction of the drag; a drag of nothing changes nothing', () => {
    expect(snapStart('2026-12-11', 0.4)).toBe('2026-12-11');
    expect(snapStart('2026-12-12', 0)).toBe('2026-12-12'); // a start that is a Saturday stays while nothing moves
    expect(snapStart('2026-12-11', 1)).toBe('2026-12-14'); // Fri to Sat: Monday
    expect(snapStart('2026-12-11', 3.4)).toBe('2026-12-14');
    expect(snapStart('2026-12-14', -1)).toBe('2026-12-11'); // Mon to Sun: Friday
    expect(snapStart('2026-12-14', -2)).toBe('2026-12-11');
    expect(snapStart('2026-12-24', 1)).toBe('2026-12-28'); // Christmas Day, then the weekend
    expect(snapStart('2026-12-28', -3)).toBe('2026-12-24');
    expect(snapStart('2027-01-15', 3)).toBe('2027-01-19'); // the third Monday of January
    expect(snapStart('2027-01-19', -1)).toBe('2027-01-15');
  });

  it('OWN-D143-AC-01 [unit] the keys step by working days, and from a day that is none to the next one', () => {
    expect(stepStart('2026-12-11', 1)).toBe('2026-12-14');
    expect(stepStart('2026-12-14', -1)).toBe('2026-12-11');
    expect(stepStart('2026-12-24', 1)).toBe('2026-12-28');
    expect(stepStart('2026-12-21', 5)).toBe('2026-12-29'); // over Christmas Day
    expect(stepStart('2026-12-12', 1)).toBe('2026-12-14');
    expect(stepStart('2026-12-12', -1)).toBe('2026-12-11');
  });

  it('OWN-D143-AC-01 [unit] an open project with a start date can move; a closed one and one with no start date cannot', () => {
    expect(['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'].filter((lifecycle) => canMove(project({ lifecycle })))).toEqual(['proposed', 'active', 'paused']);
    expect(canMove(project({}, { missing: ['start'] }))).toBe(false);
    expect(canMove(project({}, { missing: ['size'], state: 'unscheduled' }))).toBe(true);
  });

  it('OWN-D143-AC-01 [unit] the moved bar keeps the length it has; an event keeps its working days; a bar moved past the loaded months stands at their edge', () => {
    const at = (one: RoadmapProject, to: string) => { const { left, width, sliver } = movedGeometry(one, to, range, 'month'); return { left, width, sliver }; };
    expect(at(project(), '2027-02-04')).toEqual({ left: 34 * 4, width: 25 * 4, sliver: null });
    const event = project({ type: 'event' }, { start: '2027-02-01', finish: '2027-02-02' });
    expect(at(event, '2027-02-05')).toEqual({ left: 35 * 4, width: 4 * 4, sliver: null }); // Fri to Mon
    expect(at(project(), '2028-02-04').sliver).toBe('right');
    // no End date inside the planning horizon, and a start before the loaded months: drawn from edge to edge, before and after
    expect(at(project({}, { state: 'beyond-horizon', start: '2026-12-01', finish: null }), '2026-12-04')).toEqual({ left: 0, width: 365 * 4, sliver: null });
  });
});

describe('the change set of a move', () => {
  const milestone = (id: string, date: string | null, over: Record<string, unknown> = {}) => ({ id, version: 2, projectId: 'p1', kind: 'milestone' as const, name: id, date, status: 'upcoming' as const, ...over });

  it('OWN-D143-AC-01 [unit] a work project sends its start date alone, so the server carries its milestones and waits', () => {
    expect(moveOperations(project(), '2027-02-04', null)).toEqual([{ op: 'update', entity: 'projects', id: 'p1', expectedVersion: 4, data: { startDate: '2027-02-04' } }]);
  });

  it('OWN-D143-AC-01 [unit] an event moves whole by working days: start, End date and open milestones; a done one, one with no date and a deadline stay', () => {
    const event = project({ type: 'event' }, { start: '2027-02-01', finish: '2027-02-03' });
    const items = { milestones: [milestone('m1', '2027-02-03'), milestone('m2', '2027-02-02', { status: 'done' }), milestone('m3', null), milestone('d1', '2027-02-03', { kind: 'deadline' }), milestone('m4', '2027-02-03', { projectId: 'p2' })] };
    expect(moveOperations(event, '2027-02-04', items)).toEqual([
      { op: 'update', entity: 'projects', id: 'p1', expectedVersion: 4, data: { startDate: '2027-02-04', finishDate: '2027-02-08', carry: false } }, // three working days before and after
      { op: 'update', entity: 'milestones', id: 'm1', expectedVersion: 2, data: { date: '2027-02-08' } }, // by calendar days it would be a Saturday
    ]);
    const weekend = project({ type: 'event' }, { start: '2027-02-06', finish: '2027-02-07' }); // Saturday and Sunday
    expect(moveOperations(weekend, '2027-02-08', { milestones: [milestone('m1', '2027-02-07'), milestone('m2', '2027-02-08')] }).map((op) => 'data' in op && op.data)).toEqual([{ startDate: '2027-02-08', finishDate: '2027-02-08', carry: false }, { date: '2027-02-08' }]);
  });
});

describe('the words of a move', () => {
  const load = { changedCells: [{ personId: 'a', rowKey: 'a', name: 'Avery', ym: '2027-02', before: 0.8, after: 1.1, delta: 0.3, bandBefore: 'full', bandAfter: 'over' }], overAllocatedBefore: ['b'], overAllocatedAfter: ['a', 'b'] };
  const preview = (over: Partial<MovePreview> = {}): MovePreview => ({
    valid: true, errors: [], warnings: [{ message: 'The wait ends on 2027-02-02.' }],
    sideEffects: [{ entity: 'milestones', id: 'm1', field: 'date', before: '2027-02-10', after: '2027-02-15' }],
    impact: { finishChanges: [{ projectId: 'p1', projectKey: 'alpha', before: '2027-02-25', after: '2027-03-02' }, { projectId: 'p2', projectKey: 'beta', before: '2027-03-01', after: '2027-03-04' }], milestoneChanges: [], load } as unknown as MovePreview['impact'], ...over,
  });

  it('OWN-D143-AC-01 [unit] the strip says the End dates, what moves along, who becomes over-allocated, the load and the warnings; a refusal says why', () => {
    const lines = moveLines(preview(), 'p1', []);
    expect(lines[0]).toBe('End date 2/25/27 → 3/2/27; beta End date 3/1/27 → 3/4/27; moves 1 milestone with it.');
    expect(lines[1]).toBe('Avery becomes over-allocated.');
    expect(lines[2]).toMatch(/^Total load changes for 1 person: Avery, Feb 2027/);
    expect(lines[3]).toBe('The wait ends on 2/2/27.');
    const again = { ...load, changedCells: [{ ...load.changedCells[0], overBefore: false, overAfter: true }], overAllocatedBefore: ['a'], overAllocatedAfter: ['a'] }; // over-allocated in a later month already (owner 2026-12-30)
    expect(moveLines(preview({ impact: { ...preview().impact, load: again } as unknown as MovePreview['impact'] }), 'p1', [])[1]).toBe('Avery becomes over-allocated in more months.');
    expect(moveLines(preview({ valid: false }), 'p1', [])).toEqual([]);
    expect(refusedText({ errors: [{ message: 'Not before 2027-01-01.' }, { message: 'Not before 2027-01-01.' }] })).toBe('This cannot be saved: Not before 1/1/27.');
  });

  it('OWN-D143-AC-01 [unit] the toast names the project, its new start and what moved with it; a conflict offers to move again', () => {
    const effects = [{ entity: 'milestones', id: 'm1', field: 'date' }, { entity: 'waits', id: 'w1', field: 'startDate' }, { entity: 'waits', id: 'w2', field: 'startDate' }];
    expect(movedText(project(), '2027-02-04', [], effects)).toBe('"Alpha" starts Thu 2/4/27. 1 milestone and 2 waits moved with it.');
    expect(movedText(project(), '2027-02-04', [], [])).toBe('"Alpha" starts Thu 2/4/27.');
    expect(moveFailure(new ApiError(409, { code: 'version_conflict' } as never, null, null)).message).toBe('Someone changed this since you opened it. Move again to move it as it is now, or Cancel.');
  });

  it('OWN-D143-AC-01 [unit] a screen reader hears the bar picked up, each new date and the bar put back; a mouse drag says nothing', () => {
    const at = (to: string, phase: BarMove['phase'] = 'keys'): BarMove => ({ project: project(), to, phase, by: 'keys' });
    expect(moveSaid(null, at('2027-02-01'))).toMatch(/^Moving Alpha\. Start Mon 2\/1\/27\. Left and Right arrow/);
    expect(moveSaid(at('2027-02-01'), at('2027-02-02'))).toBe('Start Tue 2/2/27.');
    expect(moveSaid(at('2027-02-02'), null)).toBe('Alpha is not moved.');
    expect(moveSaid(null, at('2027-02-02', 'drag'))).toBeNull();
    expect(moveSaid(null, null)).toBeNull();
  });
});

describe('the keyboard', () => {
  it('OWN-D143-AC-01 [unit] M picks a bar up; with Shift an arrow is five days and not one; the mark kept for Back is a milestone or a deadline of the chart and nothing else', () => {
    expect(isShortcut('roadmap.move', { key: 'm' })).toBe(true);
    expect(isShortcut('roadmap.move', { key: 'm', metaKey: true })).toBe(false);
    expect([isShortcut('move.day', { key: 'ArrowLeft', shiftKey: true }), isShortcut('move.week', { key: 'ArrowLeft', shiftKey: true })]).toEqual([false, true]);
    expect(heldMark({ ppRoadmapMark: 'roadmap-milestone-ms_01' })).toBe('roadmap-milestone-ms_01');
    for (const state of [null, 'x', {}, { ppRoadmapMark: 3 }, { ppRoadmapMark: 'roadmap-milestone-"]' }, { ppRoadmapMark: 'shell-user' }]) expect(heldMark(state)).toBeNull();
  });
});
