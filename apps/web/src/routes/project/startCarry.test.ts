// P5 (OWN-D76): the words about what a new start date carries. The moves are the server's (`sideEffects`); synthetic values only.
import { describe, expect, it } from 'vitest';
import { canCarry, carriedText, carryNotice } from './startCarry.ts';
import type { CarryPreview, SideEffect, StartItems } from './startCarry.ts';

const work = { type: 'work' as const, startDate: '2026-12-07' };
const event = { type: 'event' as const, startDate: '2027-03-01' };
const items: StartItems = {
  milestones: [
    { id: 'm1', kind: 'milestone', name: 'Kickoff', date: '2026-12-08', status: 'done' },
    { id: 'm2', kind: 'milestone', name: 'Design', date: '2026-12-11', status: 'upcoming' },
    { id: 'm3', kind: 'milestone', name: 'Someday', date: null, status: 'upcoming' },
    { id: 'd1', kind: 'deadline', name: 'Audit', date: '2027-01-29', status: 'upcoming' },
  ],
  waits: [{ id: 'w1', name: 'Vendor', startDate: '2026-12-14' }],
};
const effect = (entity: string, id: string, field: string, before: string, after: string): SideEffect => ({ entity, id, field, before, after });
const both = [effect('milestones', 'm2', 'date', '2026-12-11', '2026-12-18'), effect('waits', 'w1', 'startDate', '2026-12-14', '2026-12-21')];
const answer = (sideEffects: SideEffect[], over: Partial<CarryPreview> = {}): CarryPreview => ({ valid: true, errors: [], warnings: [], sideEffects: sideEffects as CarryPreview['sideEffects'], impact: { scheduleNotes: { added: [] } }, ...over });

describe('what goes with a new start date (P5)', () => {
  it('OWN-D76 [unit] the notice names what moves with old and new dates and by how much, what follows, and what stays and why', () => {
    expect(carryNotice(answer(both), work, '2026-12-14', items, true)).toBe('Moves with the start, 5 working days later: milestone "Design" 12/11/26 → 12/18/26; wait "Vendor" 12/14/26 → 12/21/26. Not moved: milestone "Kickoff" (done); deadline "Audit". Calculated milestones follow the tasks by themselves.');
    expect(carryNotice(answer([...both, effect('dependencies', 'x', 'needBy', '2026-12-11', '2026-12-18')]), work, '2026-12-14', items, true)).toContain(" 1 needed-by date set to a milestone's date follows it.");
    expect(carryNotice(answer([effect('waits', 'w1', 'startDate', '2026-12-14', '2026-12-11')]), work, '2026-12-04', { milestones: [], waits: items.waits }, true)).toBe('Moves with the start, 1 working day earlier: wait "Vendor" 12/14/26 → 12/11/26.');
    expect(carryNotice(answer([]), work, '2026-12-06', items, true)).toBe('No milestone or wait moves. Calculated milestones follow the tasks by themselves.'); // OWN-D80: "Someday" has no date
    expect(carryNotice(answer([]), work, '2026-12-06', { ...items, milestones: items.milestones.filter((m) => m.date !== null) }, true)).toBe('No milestone or wait moves.');
  });
  it('OWN-D76 [unit] more than five are counted, with the span of their dates', () => {
    const many = Array.from({ length: 6 }, (_, i) => effect('milestones', `x${i}`, 'date', `2026-12-1${i}`, `2027-01-1${i}`));
    expect(carryNotice(answer([...many, both[1] as SideEffect]), work, '2026-12-14', { milestones: [], waits: items.waits }, true)).toBe('Moves with the start, 5 working days later: 6 milestones (12/10/26 to 12/15/26 → 1/10/27 to 1/15/27); 1 wait (12/14/26 → 12/21/26).');
    const done = Array.from({ length: 6 }, (_, i) => ({ id: `z${i}`, kind: 'milestone' as const, name: 'Z', date: '2026-12-08', status: 'done' as const }));
    expect(carryNotice(answer(both), work, '2026-12-14', { ...items, milestones: [...items.milestones, ...done] }, true)).toContain('Not moved: 7 done milestones and 1 deadline.');
  });
  it('OWN-D76 [unit] with the box off nothing moves; what the server finds left before the start is said; a change it would refuse is said too', () => {
    expect(carryNotice(answer([]), work, '2026-12-14', items, false)).toBe('Only the start date changes. Every milestone and wait stays where it is. Calculated milestones follow the tasks by themselves.');
    const found = answer([], { warnings: [{ code: 'wait.before_start', message: 'The wait "Vendor" ends on 2026-12-16, before the project starts on 2027-01-04; it pauses nothing.' }], impact: { scheduleNotes: { added: [{ code: 'milestone.outside_project_dates', milestoneId: 'm2', text: 'Alpha milestone 2 (Design): 2026-12-11 is outside' }, { code: 'milestone.outside_project_dates', milestoneId: 'elsewhere', text: 'Beta' }] } } });
    expect(carryNotice(found, work, '2027-01-04', items, false)).toBe('Only the start date changes. Every milestone and wait stays where it is. Calculated milestones follow the tasks by themselves. Check afterwards: Alpha milestone 2 (Design): 12/11/26 is outside; The wait "Vendor" ends on 12/16/26, before the project starts on 1/4/27; it pauses nothing.');
    expect(carryNotice(answer([], { valid: false, impact: null, errors: [{ message: 'The start is after the end date.' }] }), event, '2027-03-08', items, false)).toBe('This cannot be saved: The start is after the end date.');
  });
  it('OWN-D76 [unit] an event moves its end date and milestones by working days, as the items of a work project do (OWN-D150)', () => {
    const effects = [effect('projects', 'p', 'finishDate', '2027-03-05', '2027-03-12'), effect('milestones', 'm2', 'date', '2027-03-02', '2027-03-09')];
    expect(carryNotice(answer(effects), event, '2027-03-08', { milestones: [items.milestones[1] as StartItems['milestones'][number]], waits: [] }, true)).toBe('Moves with the start, 5 working days later: end date 3/5/27 → 3/12/27; milestone "Design" 3/2/27 → 3/9/27.');
    expect(carriedText(effects, event, '2027-03-08', true)).toBe('Start date saved. The end date and 1 milestone moved by 5 working days.');
    expect(carriedText([], event, '2027-03-08', false)).toBe('Start date saved. The end date and milestones were not moved.');
  });
  it('OWN-D76 [unit] the toast says what moved, or that nothing else did', () => {
    expect(carriedText(both, work, '2026-12-21', true)).toBe('Start date saved. 1 milestone and 1 wait moved by 10 working days.');
    expect(carriedText([], work, '2026-12-21', true)).toBe('Start date saved. No other dates you entered were moved.'); // OWN-D178-AC-06: the End date and calculated milestones did move
    expect(carriedText([], work, '2026-12-21', false)).toBe('Start date saved. The milestones and waits were not moved.');
    expect(carriedText([], { type: 'work', startDate: null }, '2026-12-21', true)).toBe('Start date saved. No other dates you entered were moved.');
    expect(carriedText([], event, '2027-03-02', true)).toBe('Start date saved. Nothing else moved.'); // an event has no calculated date
  });
  it('OWN-D76 [unit] the choice is offered by what is stored: not for a first start date, nor when nothing could move', () => {
    expect(canCarry(work, items)).toBe(true);
    expect(canCarry({ ...work, startDate: null }, items)).toBe(false);
    expect(canCarry(work, { milestones: items.milestones.filter((m) => m.id !== 'm2'), waits: [] })).toBe(false); // done, undated, deadline
    expect(canCarry(event, { milestones: [], waits: [] })).toBe(true); // its end date
  });
});
