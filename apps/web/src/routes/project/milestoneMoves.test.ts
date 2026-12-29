// OWN-D62, OWN-D80: which milestones the project page offers to move to their planned date, and the reason written with the move.
import { describe, expect, it } from 'vitest';
import { moveReason, plannedMoves } from './milestoneMoves.ts';

const m = (id: string, date: string | null, over: Record<string, unknown> = {}) => ({ id, kind: 'milestone', name: `M ${id}`, date, status: 'upcoming', ...over });
const p = (id: string, version: number, plannedDate: string | null, taskIds: string[] = ['t']) => ({ id, version, plannedDate, taskIds });

describe('OWN-D62 moves to the planned date', () => {
  it('OWN-D62-AC-12, OWN-D80: offers a move only where an open milestone with tasks has a planned date that differs from its date', () => {
    const milestones = [m('a', '2027-01-15'), m('b', '2027-01-29'), m('c', '2027-01-06', { status: 'done' }), m('d', null), m('e', '2027-02-01'), m('gate', '2027-03-01'), m('dl', '2027-02-26', { kind: 'deadline' })];
    const planned = [p('a', 3, '2027-01-07'), p('b', 1, '2027-01-29'), p('c', 2, '2027-01-05'), p('d', 1, '2027-02-10'), p('e', 1, null), p('gate', 1, '2027-02-01', []), p('dl', 1, null)];
    expect(plannedMoves(milestones, planned)).toEqual([
      { id: 'a', version: 3, name: 'M a', from: '2027-01-15', to: '2027-01-07' },
      { id: 'd', version: 1, name: 'M d', from: null, to: '2027-02-10' }, // a calculated milestone can be pinned at its date
    ]); // not the gate: no task leads to it, so its planned date is only that of the milestone before it
    expect(plannedMoves(milestones, undefined)).toEqual([]); // the computed view has not loaded: nothing is offered
  });
  it('OWN-D62-AC-13: the reason names the milestone and its new date, or the count', () => {
    expect(moveReason([{ id: 'a', version: 3, name: 'Go live', from: '2027-01-15', to: '2027-01-07' }])).toBe('Milestone "Go live" pinned to its planned date, 1/7/27.');
    expect(moveReason([{ id: 'a', version: 3, name: 'A', from: null, to: '2027-01-07' }, { id: 'b', version: 1, name: 'B', from: null, to: '2027-01-08' }])).toBe('2 milestones pinned to their planned dates.');
  });
});
